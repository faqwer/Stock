import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { app, dialog } from 'electron'

/**
 * repoRoot(자동매매 리포 루트) 결정 — 스펙 §3의 3단 폴백.
 *   1순위 process.env.STOCK_REPO_ROOT → 2순위 userData/config.json → 3순위 디렉터리 선택 다이얼로그
 *
 * 세 경로 모두 같은 검증을 통과해야 한다. env가 틀렸다고 조용히 진행하지 않는다.
 */

interface Candidate {
  source: string
  path: string
}

/** 검증 통과면 null, 실패면 사유 문자열(문제된 값 포함). */
function invalidReason(root: string): string | null {
  if (!root.trim()) return '경로가 비어 있습니다'
  if (!existsSync(root)) return `디렉터리가 존재하지 않습니다: ${root}`
  if (!existsSync(join(root, 'engine', 'daemon.mjs'))) {
    return `engine/daemon.mjs 가 없습니다 (자동매매 리포가 아닙니다): ${root}`
  }
  // .git이 없으면 git이 부모 디렉터리로 올라가 **다른 리포**를 건드린다(스펙 §3 · W-1의 전제).
  // 워크트리·서브모듈은 .git이 파일이므로 디렉터리 여부는 따지지 않고 존재만 확인한다.
  if (!existsSync(join(root, '.git'))) {
    return `.git 이 없습니다 (리포 루트가 아닙니다): ${root}`
  }
  return null
}

function configFile(): string {
  return join(app.getPath('userData'), 'config.json')
}

/** 저장된 경로 읽기. 파일이 없거나 깨졌으면 null — 다음 순위로 넘어간다. */
function readSavedRoot(): string | null {
  try {
    const raw = readFileSync(configFile(), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    const value = (parsed as { repoRoot?: unknown } | null)?.repoRoot
    return typeof value === 'string' && value.trim() ? value : null
  } catch {
    return null
  }
}

/** 검증을 통과한 경로만 저장한다. tmp→rename — 저장 중 종료돼도 반쪽 JSON이 남지 않게. */
function saveRoot(root: string): void {
  const file = configFile()
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, `${JSON.stringify({ repoRoot: root }, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch (e) {
    // 설정 저장 실패는 치명적이지 않다 — 다음 실행에서 다시 물어보면 된다.
    console.error(`[gui] 설정 저장 실패(${file}):`, e instanceof Error ? e.message : e)
  }
}

async function warn(source: string, reason: string): Promise<void> {
  console.error(`[gui] repoRoot 거부 — ${source}: ${reason}`)
  await dialog.showMessageBox({
    type: 'warning',
    title: '리포 경로가 올바르지 않습니다',
    message: `${source}의 경로를 쓸 수 없습니다.`,
    detail: `${reason}\n\nengine/daemon.mjs 와 .git 이 모두 있는 디렉터리를 선택해 주세요.`,
    buttons: ['확인'],
  })
}

/**
 * @returns 검증을 통과한 절대 경로. 사용자가 다이얼로그를 취소하면 null(→ 호출부가 앱을 종료한다).
 */
export async function resolveRepoRoot(): Promise<string | null> {
  const candidates: Candidate[] = []
  const fromEnv = process.env.STOCK_REPO_ROOT
  if (fromEnv) candidates.push({ source: 'STOCK_REPO_ROOT 환경변수', path: fromEnv })
  const fromConfig = readSavedRoot()
  if (fromConfig) candidates.push({ source: `설정 파일(${configFile()})`, path: fromConfig })

  for (const candidate of candidates) {
    const root = resolve(candidate.path)
    const reason = invalidReason(root)
    if (!reason) return root
    await warn(candidate.source, reason)
  }

  // 3순위: 유효한 경로를 고르거나 취소할 때까지 반복한다.
  for (;;) {
    const picked = await dialog.showOpenDialog({
      title: '자동매매 리포 루트를 선택하세요 (engine/daemon.mjs 와 .git 이 있는 폴더)',
      properties: ['openDirectory'],
    })
    if (picked.canceled || !picked.filePaths[0]) return null

    const root = resolve(picked.filePaths[0])
    const reason = invalidReason(root)
    if (reason) {
      await warn('선택한 폴더', reason)
      continue
    }
    saveRoot(root)
    return root
  }
}
