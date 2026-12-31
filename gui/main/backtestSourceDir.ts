/**
 * 백테스트 원천 폴더 지정 (후보 DU §12 · 2026-11-13 사용자 요청 — 설치본은 코드 루트가 resources/ 라 리포 backtest-data/ 를 못 본다)
 *
 * 우선순위: **GUI 지정 > `.env` 의 `BACKTEST_DATA_DIR` > 기본값**(리포 backtest-data/ → 데이터 루트 cache/l-backtest/ — `bt-paths.mjs` 가 정한다).
 * 구현은 자식 env 의 `BACKTEST_DATA_DIR` 주입 1벌(`dataDirEnv`) — 탭의 러너·커버리지·KRX 받기·**장후 수집기**·종가 매수 고르기(`nightPick.ts`)가 모두 이 함수를 쓴다
 * (⛔ 사본 금지 — 갈라지면 매일 수집분이 다른 폴더에 쌓인다).
 *
 * 저장 = `<데이터 루트>/backtest-settings.json`(설치 폴더 밖 · 원자적). ⛔ `.env`·`state/` 에 쓰지 않는다(스펙 §4 불변식).
 * ⛔ 이 파일은 electron·backtest.ts 를 import 하지 않는다(수집기가 쓴다 — G-DU5 · 순환 0).
 */
import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

import { readEnvText, valueOf } from './envFile'

export type SourceOrigin = 'picked' | 'env' | 'default'
export interface SourceDirInfo {
  origin: SourceOrigin
  /** 지정·.env 폴더의 절대경로. 기본값이면 null(실제 폴더는 러너가 정하고 커버리지 응답 `dir` 이 말한다). */
  dir: string | null
  /** 지정한 폴더가 지금 없다(지워짐·드라이브 분리) — 실행을 막지 않고 사유를 보인다. */
  missing: boolean
  /** 화면 문구(main 원천). */
  text: string
}

export const SOURCE_SETTINGS_FILE = 'backtest-settings.json'
export const ORIGIN_LABEL: Record<SourceOrigin, string> = { picked: '지정', env: '.env', default: '기본값' }
export const MISSING_TEXT = '지정 폴더 없음 — 다시 고르거나 기본값으로'
/** KRX 약관 §11② 안내(차단 아님). */
export const SOURCE_NOTICE = '원천은 이 PC 에서만 관리한다(KRX 약관) — 클라우드 동기화 폴더(OneDrive 등)·공유 폴더는 고르지 않는다.'

const settingsFile = (dataRoot: string) => join(dataRoot, SOURCE_SETTINGS_FILE)

/** `.env` 본문(읽기 전용) — 판독 실패 = null(.env 없음과 같게 다룬다 · 우선순위 2단을 건너뛴다). 탭·장후 수집기 공용 1벌. */
export function readEnvTextOrNull(dataRoot: string): string | null {
  try {
    return readEnvText(dataRoot)
  } catch {
    return null
  }
}

/** 절대경로 + 존재하는 디렉터리인가. 통과 = null · 아니면 사유(문제 값 포함). 빈 폴더는 통과(= 전부 누락 → KRX 에서 받기). */
export function invalidDirReason(dir: unknown): string | null {
  if (typeof dir !== 'string' || dir.trim() === '') return '폴더 경로가 비었다'
  if (!isAbsolute(dir)) return `절대경로가 아니다 (${dir})`
  try {
    return statSync(dir).isDirectory() ? null : `폴더가 아니다 (${dir})`
  } catch {
    return `폴더가 없다 (${dir})`
  }
}

/** 저장된 지정 폴더(문자열 · 절대경로)만 돌려준다. 파일 없음·손상·형식 오류 = null(지정 없음 — 추측으로 메우지 않는다). */
export function readPickedDir(dataRoot: string): string | null {
  try {
    const j = JSON.parse(readFileSync(settingsFile(dataRoot), 'utf8')) as { sourceDir?: unknown } | null
    const v = j && typeof j === 'object' ? j.sourceDir : null
    return typeof v === 'string' && v !== '' && isAbsolute(v) ? v : null
  } catch {
    return null
  }
}

/** 지정 저장(null = 해제). 원자적(tmp → rename) — 반쪽 파일이 지정을 조용히 지우지 않게. 던진다(호출부가 사유를 보인다). */
export function writePickedDir(dataRoot: string, dir: string | null): void {
  const file = settingsFile(dataRoot)
  writeFileSync(`${file}.tmp`, `${JSON.stringify(dir === null ? {} : { sourceDir: dir }, null, 2)}\n`, 'utf8')
  renameSync(`${file}.tmp`, file)
}

/** 우선순위 3단(순수에 가깝다 — 파일 판독 2회). */
export function resolveSourceDir(dataRoot: string, envText: string | null): SourceDirInfo {
  const picked = readPickedDir(dataRoot)
  if (picked !== null) {
    const missing = invalidDirReason(picked) !== null
    return { origin: 'picked', dir: picked, missing, text: missing ? `${ORIGIN_LABEL.picked} · ${MISSING_TEXT}` : ORIGIN_LABEL.picked }
  }
  const env = (envText ? valueOf(envText, 'BACKTEST_DATA_DIR') : null)?.trim() || null
  if (env) return { origin: 'env', dir: env, missing: false, text: ORIGIN_LABEL.env }
  return { origin: 'default', dir: null, missing: false, text: ORIGIN_LABEL.default }
}

/** 자식 env 주입 1벌 — 지정·.env 가 있으면 `BACKTEST_DATA_DIR`, 없으면 넣지 않는다(러너의 bt-paths 기본값이 정한다). */
export function dataDirEnv(dataRoot: string, envText: string | null): Record<string, string> {
  const s = resolveSourceDir(dataRoot, envText)
  return s.dir ? { BACKTEST_DATA_DIR: s.dir } : {}
}
