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

/**
 * 보유 포지션 파일 경로. **드라이런과 실거래는 절대 같은 파일을 쓰지 않는다.**
 *
 * 공유하면 드라이런 테스트 한 번이 실보유 종목의 손절선·pending 주문을 덮어쓴다.
 * daily-risk가 같은 이유로 이미 분리돼 있다(daemon.mjs). positions는 소비처가
 * daemon·rollover-lines·settle-day 셋이라, 각자 경로를 계산하면 한 곳을 빠뜨렸을 때
 * 조용히 실거래 파일을 건드린다 — 규칙을 여기 한 곳에 고정한다.
 *
 * 기본값을 두지 않는다. 인자를 빠뜨린 미래의 호출이 조용히 실거래 파일을 건드리는 것이
 * 이 함수가 막으려는 사고이므로, 누락은 즉시 실패해야 한다.
 *
 * @param dryRun 호출자의 --dry-run 플래그 (boolean 필수)
 */
export function positionsPath(dryRun) {
  if (typeof dryRun !== 'boolean') {
    throw new TypeError(`positionsPath(dryRun): boolean이 필요하다 (받은 값: ${dryRun})`)
  }
  return statePath(dryRun ? 'positions.dryrun.json' : 'positions.json')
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
