/**
 * 상태 파일 read/write — 원자성 보장 (docs/ARCHITECTURE.md §4.5)
 *
 * 데몬이 중간에 죽어도 파일이 반쪽으로 남지 않도록 tmp → rename 패턴을 쓴다.
 * renameSync는 같은 볼륨 내에서 원자적이다(POSIX·NTFS 모두).
 *
 * trades.jsonl만 append 허용. 나머지는 전체 덮어쓰기.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const STATE_DIR = join(ROOT, 'state')

export function statePath(name) {
  return join(STATE_DIR, name)
}

export function readJSON(path) {
  if (!existsSync(path)) return null
  const raw = readFileSync(path, 'utf8')
  if (!raw.trim()) return null
  return JSON.parse(raw)
}

export function writeJSON(path, data) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(tmp, path)
}

export function appendJSONL(path, obj) {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, JSON.stringify(obj) + '\n', { mode: 0o600 })
}

export function readJSONL(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line))
}
